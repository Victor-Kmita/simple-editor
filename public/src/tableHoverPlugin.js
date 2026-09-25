// public/src/tableHoverPlugin.js
import { ViewPlugin } from '@codemirror/view';
import { readTableAtCursor } from './tableFormats/markdownTable.js';

// Floating "Edit as grid" button shown over a table's first line when the mouse
// hovers it, as an alternative entry point to the toolbar's "Edit as grid" button.
// Positioned via view.coordsAtPos (viewport coordinates) offset by the editor
// pane's own bounding rect, since the button is appended to view.dom.parentElement
// (#editor-pane, which main.js gives `position: relative`), not to the document body.
//
// BUTTON_OFFSET must match .table-hover-btn's fixed CSS height (24px) plus a 4px
// gap above the table's first line -- a constant, not `button.offsetHeight`,
// because the button still has `display: none` (offsetHeight === 0) the very
// first time it needs to be positioned and shown.
const BUTTON_OFFSET = 28;

export function tableHoverPlugin(onOpenTable) {
  return ViewPlugin.fromClass(
    class {
      constructor(view) {
        this.view = view;
        this.currentTable = null;
        this.hideTimer = null;
        // Listeners go on `parent` (#editor-pane), NOT view.dom: the button is
        // a child of `parent` but a sibling of view.dom, so moving the mouse
        // from the editor onto the button would fire `mouseleave` on view.dom
        // (hiding the button out from under the pointer, then immediately
        // re-showing it on the next mousemove) if these were bound to view.dom
        // itself. Binding to the shared ancestor avoids that flicker entirely
        // -- CodeMirror's posAtCoords still resolves correctly for coordinates
        // that are visually under the button, since it computes from line
        // geometry, not from whatever DOM element currently paints on top.
        this.parent = view.dom.parentElement;

        this.button = document.createElement('button');
        this.button.type = 'button';
        this.button.className = 'table-hover-btn hidden';
        this.button.textContent = 'Edit as grid';
        // mousedown (not click), with preventDefault: fires before the editor
        // would otherwise process the mousedown itself (moving the cursor /
        // clearing the hover state this handler depends on), and doesn't steal
        // focus from the editor.
        this.button.addEventListener('mousedown', (e) => {
          e.preventDefault();
          if (this.currentTable) onOpenTable(this.currentTable);
        });
        this.parent.appendChild(this.button);

        this.onMouseMove = (event) => {
          if (event.target === this.button) {
            clearTimeout(this.hideTimer);
            return;
          }
          const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
          if (pos == null) return this.scheduleHide();
          const table = readTableAtCursor(view, pos);
          if (!table) return this.scheduleHide();
          clearTimeout(this.hideTimer);
          this.currentTable = table;
          const coords = view.coordsAtPos(table.from);
          if (!coords) return this.hide();
          const parentRect = this.parent.getBoundingClientRect();
          this.button.style.left = `${coords.left - parentRect.left}px`;
          this.button.style.top = `${Math.max(view.dom.offsetTop, coords.top - parentRect.top - BUTTON_OFFSET)}px`;
          this.button.classList.remove('hidden');
        };
        this.onMouseLeave = () => {
          clearTimeout(this.hideTimer);
          this.hide();
        };
        this.parent.addEventListener('mousemove', this.onMouseMove);
        this.parent.addEventListener('mouseleave', this.onMouseLeave);
      }
      hide() {
        this.currentTable = null;
        this.button.classList.add('hidden');
      }
      scheduleHide() {
        clearTimeout(this.hideTimer);
        this.hideTimer = setTimeout(() => this.hide(), 150);
      }
      destroy() {
        clearTimeout(this.hideTimer);
        this.parent.removeEventListener('mousemove', this.onMouseMove);
        this.parent.removeEventListener('mouseleave', this.onMouseLeave);
        this.button.remove();
      }
    }
  );
}

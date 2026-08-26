import { ViewPlugin, Decoration } from '@codemirror/view';
import { syntaxTree } from '@codemirror/language';

const marker = Decoration.mark({ class: 'cm-md-marker' });
const strong = Decoration.mark({ class: 'cm-md-strong' });
const em = Decoration.mark({ class: 'cm-md-em' });
const inlineCode = Decoration.mark({ class: 'cm-md-inline-code' });
const codeBlock = Decoration.mark({ class: 'cm-md-codeblock' });
const url = Decoration.mark({ class: 'cm-md-url' });
const headings = {};
for (let level = 1; level <= 6; level++) {
  headings[level] = Decoration.mark({ class: `cm-md-h${level}` });
}
const quoteLine = Decoration.line({ class: 'cm-md-blockquote' });

const MARKER_NODES = new Set([
  'HeaderMark',
  'EmphasisMark',
  'CodeMark',
  'QuoteMark',
  'LinkMark',
  'ListMark',
  'TaskMarker',
  'StrikethroughMark',
  'TableDelimiter',
]);

function buildDecorations(view, contentStyling) {
  const decos = [];
  const doc = view.state.doc;

  for (const { from, to } of view.visibleRanges) {
    syntaxTree(view.state).iterate({
      from,
      to,
      enter: (node) => {
        if (node.from === node.to) return;
        const name = node.name;

        if (MARKER_NODES.has(name)) {
          decos.push(marker.range(node.from, node.to));
          return;
        }

        if (!contentStyling) return;

        const headingMatch = name.match(/^(?:ATX|Setext)Heading(\d)$/);
        if (headingMatch) {
          decos.push(headings[headingMatch[1]].range(node.from, node.to));
          return;
        }

        switch (name) {
          case 'TableHeader':
          case 'StrongEmphasis':
            decos.push(strong.range(node.from, node.to));
            break;
          case 'Emphasis':
            decos.push(em.range(node.from, node.to));
            break;
          case 'InlineCode':
            decos.push(inlineCode.range(node.from, node.to));
            break;
          case 'FencedCode':
          case 'CodeBlock':
            decos.push(codeBlock.range(node.from, node.to));
            break;
          case 'URL':
            decos.push(url.range(node.from, node.to));
            break;
          case 'Blockquote': {
            const first = doc.lineAt(node.from).number;
            const last = doc.lineAt(node.to).number;
            for (let n = first; n <= last; n++) {
              decos.push(quoteLine.range(doc.line(n).from));
            }
            break;
          }
        }
      },
    });
  }

  return Decoration.set(decos, true);
}

export function liveMarkdown(contentStyling = true) {
  return ViewPlugin.fromClass(
    class {
      constructor(view) {
        this.decorations = buildDecorations(view, contentStyling);
      }
      update(update) {
        if (
          update.docChanged ||
          update.viewportChanged ||
          syntaxTree(update.startState) !== syntaxTree(update.state)
        ) {
          this.decorations = buildDecorations(update.view, contentStyling);
        }
      }
    },
    { decorations: (v) => v.decorations }
  );
}

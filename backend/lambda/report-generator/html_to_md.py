"""Report HTML → Markdown, for the editable download.

Decision: convert the stored HTML instead of rendering a second format | the Markdown can
  never differ from the report on screen, and versions made before this existed download too.
Only the markup produced by render.py is handled; bar charts become tables.
"""

import re
from html.parser import HTMLParser

_SKIP = {'style', 'title', 'script'}
_HEADINGS = {'h1': '# ', 'h2': '## ', 'h3': '### '}


class _Converter(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.blocks = []      # finished Markdown blocks
        self.text = []        # text of the block being read
        self.skip = 0
        self.prefix = ''
        self.table = None     # rows of the table being read
        self.numeric = set()  # right-aligned columns
        self.divs = []        # class of each open <div>
        self.list_items = None
        self.quote = None
        self.italic = False

    # ── helpers ──
    def _take(self):
        text = ' '.join(''.join(self.text).split())
        self.text = []
        return re.sub(r'\*\*\s*\*\*', '', text).strip()

    def _flush(self, prefix='', italic=False):
        text = self._take()
        if text:
            self.blocks.append(f'{prefix}*{text}*' if italic else prefix + text)

    def _table_block(self, rows, numeric=()):
        width = max(len(r) for r in rows)
        rows = [r + [''] * (width - len(r)) for r in rows]
        rule = ['---:' if i in numeric else '---' for i in range(width)]
        self.blocks.append('\n'.join('| ' + ' | '.join(r) + ' |' for r in [rows[0], rule, *rows[1:]]))

    # ── parser events ──
    def handle_starttag(self, tag, attrs):
        classes = (dict(attrs).get('class') or '').split()
        if tag in _SKIP:
            self.skip += 1
        elif tag in _HEADINGS or tag in ('p', 'footer'):
            self._flush()
            self.italic = 'caption' in classes
        elif tag == 'div':
            self._flush()
            self.divs.append(classes)
            if 'chart' in classes:
                self.table = [['', 'Interviews']]
            elif 'bar' in classes and self.table is not None:
                if 'head' in classes:
                    self.table.clear()  # names its own columns
                self.table.append([])
        elif tag == 'table':
            self._flush()
            self.table, self.numeric = [], set()
        elif tag == 'tr':
            self.table.append([])
        elif tag in ('td', 'th'):
            self.text = []
            if 'n' in classes:
                self.numeric.add(len(self.table[-1]))
        elif tag == 'ul':
            self._flush()
            self.list_items = []
        elif tag == 'li':
            self.text = []
        elif tag == 'blockquote':
            self._flush()
            self.quote = []
        elif tag == 'cite' and self.quote is not None:
            self.quote.append(self._take())
        elif tag == 'b':
            self.text.append('**')
        elif tag == 'small':
            self.text.append(' – ')
        elif tag == 'br':
            self.text.append(' ')

    def handle_endtag(self, tag):
        if tag in _SKIP:
            self.skip -= 1
        elif tag in _HEADINGS:
            self._flush(_HEADINGS[tag])
        elif tag in ('p', 'footer'):
            if tag == 'footer':
                self.blocks.append('---')
            self._flush(italic=self.italic)
            self.italic = False
        elif tag == 'span' and self._in('bar'):
            if self.table and 'v' not in self.divs[-1]:
                self.table[-1].append(re.sub(r'\s*–$', '', self._take()))
        elif tag == 'div':
            classes = self.divs.pop() if self.divs else []
            if 'chart' in classes:
                self._table_block(self.table, set(range(1, len(self.table[0]))))
                self.table = None
            elif 'legend' in classes:
                self.text = []  # explains bar colours
            elif 'note' in classes:
                self._flush('> ')
            else:
                self._flush()
        elif tag in ('td', 'th'):
            self.table[-1].append(self._take())
        elif tag == 'table':
            if self.table:
                self._table_block(self.table, self.numeric)
            self.table = None
        elif tag == 'li':
            item = self._take()
            if item and self.list_items is not None:
                self.list_items.append(f'- {item}')
        elif tag == 'ul':
            if self.list_items:
                self.blocks.append('\n'.join(self.list_items))
            self.list_items = None
        elif tag == 'blockquote':
            self.quote.append(self._take())
            lines = [line for line in self.quote if line]
            if lines:
                self.blocks.append('\n>\n'.join(f'> {line}' for line in lines))
            self.quote = None
        elif tag == 'b':
            self.text.append('**')

    def _in(self, cls):
        return bool(self.divs) and cls in self.divs[-1]

    def handle_data(self, data):
        if self.skip:
            return
        data = re.sub(r'([\\*`<])', r'\\\1', data)
        if self.table is not None:
            data = data.replace('|', r'\|')
        self.text.append(data)


def convert(page):
    """Markdown text of a report page."""
    parser = _Converter()
    parser.feed(page)
    parser.close()
    return '\n\n'.join(parser.blocks) + '\n'

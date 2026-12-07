import json
import sys
from html.parser import HTMLParser


class SourceParser(HTMLParser):
    def __init__(self, text):
        super().__init__(convert_charrefs=False)
        self.text = text
        self.comments = []
        self.raw_tag = None
        self.lines = text.splitlines(keepends=True)

    def utf16_offset(self):
        line, column = self.getpos()
        prefix = ''.join(self.lines[:line - 1]) + self.lines[line - 1][:column]
        return len(prefix.encode('utf-16-le')) // 2

    def handle_comment(self, data):
        start = self.utf16_offset()
        comment = '<!--' + data + '-->'
        self.comments.append({'start': start, 'end': start + len(comment.encode('utf-16-le')) // 2, 'text': comment})

    def handle_starttag(self, tag, attrs):
        if any((name == 'style' or name.startswith('on')) and value and value.strip() for name, value in attrs):
            raise ValueError('inline script/style attributes must be externalized into governed JS/CSS source')
        if tag in ('script', 'style'):
            self.raw_tag = tag

    def handle_endtag(self, tag):
        if tag == self.raw_tag:
            self.raw_tag = None

    def handle_data(self, data):
        if self.raw_tag and data.strip():
            raise ValueError('inline script/style data must be externalized into governed JS/CSS source')


payload = json.load(sys.stdin)
parser = SourceParser(payload['text'])
parser.feed(payload['text'])
parser.close()
if parser.rawdata:
    raise ValueError('HTML parse failed: incomplete markup')
print(json.dumps(parser.comments))
